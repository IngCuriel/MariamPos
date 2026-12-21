import prisma from '../utils/prisma.js'
import axios from 'axios'
import dotenv from 'dotenv'

dotenv.config()

/**
 * Resuelve en CADA corrida a dónde y qué ventas sincronizar ("esta instalación =
 * una sucursal"). La ÚNICA fuente es la configuración de tienda online:
 *
 *   - Config HABILITADA con apiUrl y syncSales = true -> base = apiUrl (sin "/api"
 *     final; las rutas ya lo agregan). Se envían TODAS las ventas pendientes.
 *   - Cualquier otro caso -> no se sincroniza (skip).
 *
 * REMOTE_API_URL del .env es legacy y ya NO se usa como destino.
 * Un cambio en el modal "Configuración de Tienda Online" aplica sin reiniciar.
 */
async function resolveSalesSyncTarget() {
  try {
    const config = await prisma.onlineStoreConfig.findFirst({
      where: { enabled: true, apiUrl: { not: null } },
      orderBy: { updatedAt: 'desc' },
    })
    const fromConfig = config?.apiUrl?.trim()
    if (fromConfig) {
      if (!config.syncSales) {
        return { skip: true, reason: 'Sincronización de ventas desactivada en la configuración de tienda online' }
      }
      return {
        baseUrl: fromConfig.replace(/\/$/, '').replace(/\/api$/, ''),
        source: 'config',
      }
    }
  } catch (error) {
    console.warn('⚠️ No se pudo leer OnlineStoreConfig para el sync de ventas.', error?.message)
    return { skip: true, reason: 'No se pudo leer la configuración de tienda online' }
  }
  return { skip: true, reason: 'Tienda online no habilitada o sin URL del API' }
}

/**
 * Estados que significan "ya está en la tienda online": esas ventas se omiten.
 * Hoy el código solo escribe 'enviado'; 'sincronizado' se incluye por si hay
 * registros de versiones anteriores con ese valor.
 */
const SYNCED_SALE_STATUSES = ['enviado', 'sincronizado']

/**
 * Ventas que faltan por sincronizar: TODAS las que no estén enviadas/sincronizadas
 * (no solo 'pendiente'), para no dejar atrás registros con otros valores.
 */
const PENDING_SALES_WHERE = { syncStatus: { notIn: SYNCED_SALE_STATUSES } }
// Intervalo de sincronización: 10 minutos (600000 ms)
const SYNC_INTERVAL = (process.env.SYNC_INTERVAL_MINUTES || 10) * 60 * 1000
// Tiempo de espera para verificar conexión (más corto para no bloquear)
const CONNECTION_TIMEOUT = 2000
// Número máximo de ventas por batch
const BATCH_SIZE = 3
// Lotes por corrida: se siguen enviando lotes hasta vaciar la cola o llegar a
// este tope (60 ventas por corrida), para que el atraso acumulado se ponga al
// día rápido sin payloads grandes. El resto sigue en la próxima corrida.
const MAX_BATCHES_PER_RUN = 20
// Reintentos con backoff exponencial
const MAX_RETRIES = 3
const INITIAL_RETRY_DELAY = 1000 // 1 segundo

// Estado del servicio
let syncIntervalId = null
let isSyncing = false
let lastSyncTime = null
let consecutiveFailures = 0

/**
 * Verifica si hay conexión a internet de manera eficiente
 * Usa un endpoint ligero para no consumir muchos recursos
 */
async function hasInternetConnection(baseUrl) {
  if (!baseUrl) return false
  try {
    // Usar un endpoint simple o un ping a un servicio confiable
    await axios.get(`${baseUrl}/health`, { 
      timeout: CONNECTION_TIMEOUT,
      validateStatus: (status) => status < 500 // Acepta 200-499 como conexión válida
    })
    return true
  } catch (error) {
    // Si el endpoint /health no existe, intentar con el endpoint de ventas
    try {
      await axios.head(`${baseUrl}/api/sales`, { 
        timeout: CONNECTION_TIMEOUT 
      })
      return true
    } catch {
      return false
    }
  }
}

/**
 * Envía un batch de ventas con reintentos y manejo de errores
 */
async function sendSalesBatch(sales, baseUrl, retryCount = 0) {
  try {
    const res = await axios.post(`${baseUrl}/api/sales/bulk`, sales, {
      timeout: 30000, // 30 segundos timeout para la petición
      headers: {
        'Content-Type': 'application/json'
      }
    })

    if (res.status === 200 || res.status === 201) {
      const ids = sales.map((s) => s.id)
      await prisma.sale.updateMany({
        where: { id: { in: ids } },
        data: { syncStatus: 'enviado' },
      })
      consecutiveFailures = 0 // Resetear contador de fallos
      return { success: true, count: sales.length }
    }
    
    throw new Error(`Respuesta inesperada: ${res.status}`)
  } catch (error) {
    // Si hay error y aún tenemos reintentos, intentar de nuevo con backoff
    if (retryCount < MAX_RETRIES) {
      const delay = INITIAL_RETRY_DELAY * Math.pow(2, retryCount)
      console.log(`⚠️ Error al enviar batch, reintentando en ${delay}ms... (intento ${retryCount + 1}/${MAX_RETRIES})`)
      await new Promise(resolve => setTimeout(resolve, delay))
      return sendSalesBatch(sales, baseUrl, retryCount + 1)
    }
    
    // Si se agotaron los reintentos, lanzar el error
    throw error
  }
}

/**
 * Sincroniza ventas pendientes de manera eficiente
 * Funciona de forma no bloqueante y optimizada
 */
async function syncPendingSales() {
  // Prevenir ejecuciones simultáneas
  if (isSyncing) {
    console.log('⏳ Sincronización en progreso, omitiendo esta ejecución...')
    return
  }

  isSyncing = true
  const startTime = Date.now()

  try {
    // Destino de esta corrida (solo la config de tienda online).
    const target = await resolveSalesSyncTarget()
    if (target.skip) {
      console.log(`⏸️ Sync de ventas omitido: ${target.reason}.`)
      return
    }
    const { baseUrl } = target

    // Verificar conexión de manera rápida
    const online = await hasInternetConnection(baseUrl)
    
    if (!online) {
      console.log('🌐 Sin conexión a internet. El sistema funciona en modo offline.')
      consecutiveFailures++
      
      // Si hay muchos fallos consecutivos, aumentar el intervalo temporalmente
      if (consecutiveFailures >= 5) {
        console.log('⚠️ Muchos fallos consecutivos. El sistema seguirá funcionando offline.')
      }
      return
    }

    // Enviar lotes (más antiguas primero) hasta vaciar la cola o llegar al tope
    // de la corrida. Cada lote exitoso se marca 'enviado', así la siguiente
    // consulta trae las siguientes. Si un lote falla, se corta la corrida (el
    // catch) y se reintenta en la próxima, igual que antes.
    let sentThisRun = 0
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const pendingSales = await prisma.sale.findMany({
        where: PENDING_SALES_WHERE,
        include: {
          details: {
            include: {
              product: {
                select: {
                  id: true,
                  name: true,
                  code: true
                }
              }
            }
          }
        },
        take: BATCH_SIZE,
        orderBy: { createdAt: 'asc' }, // Enviar las más antiguas primero
      })

      if (pendingSales.length === 0) break

      const result = await sendSalesBatch(pendingSales, baseUrl)
      if (!result.success) break
      sentThisRun += result.count
      consecutiveFailures = 0
    }

    const elapsed = Date.now() - startTime
    lastSyncTime = new Date()
    if (sentThisRun === 0) {
      console.log(`✅ No hay ventas pendientes. (${elapsed}ms)`)
    } else {
      const pendingCount = await prisma.sale.count({ where: PENDING_SALES_WHERE })
      console.log(`✅ ${sentThisRun} venta(s) sincronizada(s) correctamente. ${pendingCount} pendiente(s) restante(s). (${elapsed}ms)`)
    }

  } catch (error) {
    consecutiveFailures++
    const errorMessage = error.response?.data?.message || error.message || 'Error desconocido'
    console.error(`❌ Error al sincronizar ventas: ${errorMessage}`)
    
    // Si hay muchos fallos, no saturar los logs
    if (consecutiveFailures <= 3) {
      console.error('   Detalles:', error.response?.data || error.message)
    }
  } finally {
    isSyncing = false
    const elapsed = Date.now() - startTime
    if (elapsed > 5000) {
      console.warn(`⚠️ La sincronización tardó ${elapsed}ms (más de lo esperado)`)
    }
  }
}

/**
 * Obtiene estadísticas de sincronización
 */
export async function getSyncStats() {
  const target = await resolveSalesSyncTarget()
  const pendingCount = await prisma.sale.count({ where: PENDING_SALES_WHERE })
  
  const syncedCount = await prisma.sale.count({
    where: { syncStatus: { in: SYNCED_SALE_STATUSES } }
  })

  const online = target.skip ? false : await hasInternetConnection(target.baseUrl)

  return {
    enabled: !target.skip,
    source: target.skip ? null : target.source,
    reason: target.skip ? target.reason : null,
    pending: pendingCount,
    synced: syncedCount,
    online,
    lastSync: lastSyncTime,
    isSyncing,
    consecutiveFailures
  }
}

/**
 * Dispara una corrida inmediata en segundo plano (p. ej. al activar
 * "Sincronizar ventas automáticamente"), sin esperar al siguiente intervalo.
 * Nunca lanza: si ya hay una corrida en curso no hace nada.
 */
export function triggerSalesSyncNow() {
  if (isSyncing) return
  syncPendingSales().catch((error) => {
    console.error('❌ Error en la sincronización inmediata de ventas:', error?.message)
  })
}

/**
 * Fuerza una sincronización inmediata (útil para testing o sincronización manual)
 */
export async function forceSync() {
  if (isSyncing) {
    throw new Error('Ya hay una sincronización en progreso')
  }
  
  console.log('🔄 Sincronización forzada iniciada...')
  await syncPendingSales()
}

/**
 * Inicia el ciclo automático de sincronización
 * Funciona de forma híbrida: offline-first con sincronización automática
 */
export async function startSyncLoop() {
  if (syncIntervalId) {
    console.log('⚠️ El servicio de sincronización ya está en ejecución')
    return
  }

  console.log('🔁 Servicio de sincronización híbrido iniciado...')
  console.log(`   Intervalo: ${SYNC_INTERVAL / 1000 / 60} minutos`)
  console.log('   API remota: configuración de tienda online (habilitada + "Sincronizar ventas")')
  console.log(`   Modo: Offline-first (funciona sin internet)`)
  
  // Sincronizar inmediatamente al iniciar (si hay conexión)
  // Usar setTimeout para no bloquear el inicio del servidor
  setTimeout(async () => {
    await syncPendingSales()
  }, 5000) // Esperar 5 segundos después del inicio para no sobrecargar

  // Configurar intervalo periódico
  syncIntervalId = setInterval(async () => {
    await syncPendingSales()
  }, SYNC_INTERVAL)

  console.log('✅ Servicio de sincronización activo')
}

/**
 * Detiene el servicio de sincronización
 */
export async function stopSyncLoop() {
  if (syncIntervalId) {
    clearInterval(syncIntervalId)
    syncIntervalId = null
    console.log('🛑 Servicio de sincronización detenido')
  }
}

/**
 * Limpieza al cerrar la aplicación
 * Nota: Los handlers de SIGINT/SIGTERM se manejan en index.mjs para evitar conflictos
 * Este módulo solo exporta stopSyncLoop() para ser llamado desde el handler principal
 */
