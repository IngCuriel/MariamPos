import prisma from "../utils/prisma.js";

export const getClients = async (req, res) => {
  try {
    const { search, page, limit } = req.query;

    // Filtro de búsqueda en la query (name/alias/phone).
    // Nota: SQLite usa LIKE (case-insensitive para ASCII, sensible a acentos).
    const trimmedSearch = typeof search === "string" ? search.trim() : "";
    const where = trimmedSearch
      ? {
          OR: [
            { name: { contains: trimmedSearch } },
            { alias: { contains: trimmedSearch } },
            { phone: { contains: trimmedSearch } },
          ],
        }
      : {};

    // Modo retrocompatible: sin `page`, devolver el array plano (como antes).
    if (page === undefined) {
      const clients = await prisma.client.findMany({
        where,
        orderBy: { name: "asc" },
      });
      return res.json(clients);
    }

    // Modo paginado: skip/take + count en la base de datos.
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, parseInt(limit, 10) || 10);

    const total = await prisma.client.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / limitNum));
    const safePage = Math.min(pageNum, totalPages);
    const skip = (safePage - 1) * limitNum;

    const clients = await prisma.client.findMany({
      where,
      orderBy: { name: "asc" },
      skip,
      take: limitNum,
    });

    res.json({
      clients,
      pagination: {
        page: safePage,
        limit: limitNum,
        total,
        totalPages,
        hasNext: safePage < totalPages,
        hasPrev: safePage > 1,
      },
    });
  } catch (error) {
    console.error("Error al obtener clientes:", error);
    res.status(500).json({ error: "Error al obtener clientes" });
  }
};

export const getClientById = async (req, res) => {
  try {
    const { id } = req.params;
    const client = await prisma.client.findUnique({
      where: { id },
    });

    if (!client) {
      return res.status(404).json({ error: "Cliente no encontrado" });
    }

    res.json(client);
  } catch (error) {
    console.error("Error al obtener cliente:", error);
    res.status(500).json({ error: "Error al obtener cliente" });
  }
};

export const createClient = async (req, res) => {
  try {
    const { name, alias, phone, allowCredit, creditLimit } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: "El nombre es obligatorio" });
    }

    const newClient = await prisma.client.create({
      data: {
        name: name.trim(),
        alias: alias?.trim() || null,
        phone: phone?.trim() || null,
        allowCredit: allowCredit === true || allowCredit === "true",
        creditLimit: creditLimit ? parseFloat(creditLimit) : 0,
      },
    });
    res.status(201).json(newClient);
  } catch (error) {
    console.error("Error al crear cliente:", error);
    res.status(500).json({ error: "Error al crear cliente" });
  }
};

export const updateClient = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, alias, phone, allowCredit, creditLimit } = req.body;

    const existingClient = await prisma.client.findUnique({
      where: { id },
    });

    if (!existingClient) {
      return res.status(404).json({ error: "Cliente no encontrado" });
    }

    const updateData = {};
    if (name !== undefined) updateData.name = name.trim();
    if (alias !== undefined) updateData.alias = alias?.trim() || null;
    if (phone !== undefined) updateData.phone = phone?.trim() || null;
    if (allowCredit !== undefined) updateData.allowCredit = allowCredit === true || allowCredit === "true";
    if (creditLimit !== undefined) updateData.creditLimit = parseFloat(creditLimit) || 0;

    const updatedClient = await prisma.client.update({
      where: { id },
      data: updateData,
    });

    res.json(updatedClient);
  } catch (error) {
    console.error("Error al actualizar cliente:", error);
    res.status(500).json({ error: "Error al actualizar cliente" });
  }
};

/**
 * POST /clients/link-online { onlineUserId, name?, phone?, clientId? }
 *
 * Liga un cliente del POS con un usuario de la tienda online (monedero):
 * - Con `clientId`: guarda el vínculo en ese cliente.
 * - Sin `clientId`: usa el cliente ya ligado a ese usuario; si no hay, busca por
 *   teléfono; si tampoco, lo crea con `name` y `phone`.
 * Un usuario online solo puede estar ligado a un cliente, y un cliente a un usuario.
 */
export const linkOnlineClient = async (req, res) => {
  try {
    const { clientId, name, phone } = req.body ?? {};
    const onlineUserId = String(req.body?.onlineUserId ?? "").trim();
    if (!onlineUserId) {
      return res.status(400).json({ error: "onlineUserId es obligatorio", field: "onlineUserId" });
    }

    const alreadyLinked = await prisma.client.findFirst({ where: { onlineUserId } });

    if (clientId) {
      const client = await prisma.client.findUnique({ where: { id: String(clientId) } });
      if (!client) return res.status(404).json({ error: "Cliente no encontrado" });
      if (client.onlineUserId && client.onlineUserId !== onlineUserId) {
        return res.status(409).json({
          error: "Este cliente ya está ligado a otro monedero.",
          code: "CLIENT_ALREADY_LINKED",
        });
      }
      if (alreadyLinked && alreadyLinked.id !== client.id) {
        return res.status(409).json({
          error: `Este monedero ya está ligado al cliente "${alreadyLinked.name}".`,
          code: "WALLET_ALREADY_LINKED",
          client: alreadyLinked,
        });
      }
      const updated =
        client.onlineUserId === onlineUserId
          ? client
          : await prisma.client.update({ where: { id: client.id }, data: { onlineUserId } });
      return res.json({ client: updated, created: false });
    }

    if (alreadyLinked) return res.json({ client: alreadyLinked, created: false });

    const cleanPhone = typeof phone === "string" ? phone.trim() : "";
    if (cleanPhone) {
      const byPhone = await prisma.client.findFirst({ where: { phone: cleanPhone, onlineUserId: null } });
      if (byPhone) {
        const updated = await prisma.client.update({ where: { id: byPhone.id }, data: { onlineUserId } });
        return res.json({ client: updated, created: false });
      }
    }

    const cleanName = typeof name === "string" ? name.trim() : "";
    if (!cleanName) {
      return res.status(400).json({ error: "El nombre es obligatorio para crear el cliente", field: "name" });
    }
    const created = await prisma.client.create({
      data: { name: cleanName, phone: cleanPhone || null, onlineUserId },
    });
    return res.status(201).json({ client: created, created: true });
  } catch (error) {
    console.error("Error al ligar cliente con monedero:", error);
    res.status(500).json({ error: "Error al ligar el cliente con el monedero" });
  }
};

export const deleteClient = async (req, res) => {
  try {
    const { id } = req.params;

    const existingClient = await prisma.client.findUnique({
      where: { id },
    });

    if (!existingClient) {
      return res.status(404).json({ error: "Cliente no encontrado" });
    }

    await prisma.client.delete({
      where: { id },
    });

    res.json({ message: "Cliente eliminado correctamente" });
  } catch (error) {
    console.error("Error al eliminar cliente:", error);
    res.status(500).json({ error: "Error al eliminar cliente" });
  }
};