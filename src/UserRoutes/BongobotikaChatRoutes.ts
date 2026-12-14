import { Router } from "express";
import { bongobotikaAssistant } from "../Controllers/BongobotikaAssistantController";
import { logBongobotikaChatTurn } from "../Controllers/BongobotikaChatController";

const router = Router();

// Server-to-server only: guarded by the shared key inside the controller.
router.post("/chat-turns", logBongobotikaChatTurn);

// The shopping assistant (streams NDJSON). Public, rate-limited per visitor.
router.post("/assistant", bongobotikaAssistant);

export default router;
