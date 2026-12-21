import express from "express";
import {
  getClients,
  getClientById,
  createClient,
  updateClient,
  deleteClient,
  linkOnlineClient,
} from "../controllers/clientsController.js";
const router = express.Router();

router.get("/", getClients);
router.post("/link-online", linkOnlineClient);
router.get("/:id", getClientById);
router.post("/", createClient);
router.put("/:id", updateClient);
router.delete("/:id", deleteClient);

export default router;