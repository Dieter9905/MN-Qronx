import { Router } from 'express'
import auth from '../middleware/auth.js'
import * as aiController from '../controllers/aiController.js'

const router = Router()

/**
 * @swagger
 * /ai/quota:
 *   get:
 *     tags: [AI]
 *     summary: Số lượt trợ lý AI còn lại hôm nay theo gói
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Hạn mức AI trong ngày
 */
router.get('/quota', auth, aiController.getQuota)

/**
 * @swagger
 * /ai/analyze:
 *   post:
 *     tags: [AI]
 *     summary: Phân tích văn bản + chấm vào lịch thật (xung đột giờ + cách gỡ)
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [text]
 *             properties:
 *               text:
 *                 type: string
 *     responses:
 *       200:
 *         description: Danh sách công việc + conflicts + suggestions + analysis
 */
router.post('/analyze', auth, aiController.analyzeTasks)

// Chấm lại lịch cho bản nháp đã đổi giờ (không trừ lượt AI)
router.post('/check', auth, aiController.checkSchedule)

export default router