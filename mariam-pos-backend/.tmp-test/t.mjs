import prisma from "./src/utils/prisma.js";
import { createInventoryMovement } from "./src/controllers/inventoryController.js";

let pass = 0;
let fail = 0;
const ok = (cond, msg) => {
  if (cond) pass++;
  else fail++;
  console.log(cond ? "PASS" : "FAIL", msg);
};
const call = async (handler, req) => {
  const out = { status: 200, body: null };
  const res = {
    status(c) {
      out.status = c;
      return res;
    },
    json(b) {
      out.body = b;
      return res;
    },
  };
  await handler(req, res);
  return out;
};

const cat = await prisma.category.create({ data: { name: "Cat" } });
const product = await prisma.product.create({
  data: { name: "Jabon", price: 24, categoryId: cat.id, trackInventory: true },
});
await prisma.inventory.create({ data: { productId: product.id, currentStock: 2, trackInventory: true } });

const move = (type, quantity) =>
  call(createInventoryMovement, { body: { productId: product.id, type, quantity, reason: "test" } });
const stock = async () => (await prisma.inventory.findUnique({ where: { productId: product.id } })).currentStock;

await move("SALIDA", 1);
ok((await stock()) === 1, "venta con existencias: 2 - 1 = 1");

const r = await move("SALIDA", 5);
ok(r.status < 400 && (await stock()) === -4, "venta sin existencias: 1 - 5 = -4 (ya no se recorta a 0)");

const rows = await prisma.inventoryMovement.findMany({ where: { productId: product.id }, orderBy: { id: "asc" } });
ok(rows.length === 2 && rows[1].quantity === 5, "el movimiento registra las 5 piezas vendidas");

await move("ENTRADA", 10);
ok((await stock()) === 6, "compra de 10 compensa el faltante: -4 + 10 = 6 (antes habria dado 10)");

await move("SALIDA", 1);
ok((await stock()) === 5, "siguiente venta normal: 6 - 1 = 5");

console.log(pass + " pass, " + fail + " fail");
await prisma.$disconnect();
