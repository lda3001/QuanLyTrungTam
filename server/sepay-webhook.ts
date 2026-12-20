import { timingSafeEqual } from 'node:crypto'
import express, { type ErrorRequestHandler } from 'express'
import { parseSepayCredit, recordSepayCredit } from '../src/main/services/sepay-tuition.service'
import { sepayAccount } from '../src/main/services/sepay-config'
import { sessionStore } from '../src/main/services/session.store'
import { AppError } from '../src/main/utils/errors'

export const sepayWebhook = express.Router()

sepayWebhook.post(
  '/',
  (req, res, next) => {
    const apiKey = process.env.SEPAY_WEBHOOK_API_KEY?.trim()
    if (!apiKey || !sepayAccount()) {
      res.status(503).json({ success: false })
      return
    }
    const expected = Buffer.from(`Apikey ${apiKey}`)
    const actual = Buffer.from(req.get('authorization') ?? '')
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      res.status(401).json({ success: false })
      return
    }
    next()
  },
  express.json({ limit: '32kb' }),
  async (req, res) => {
    try {
      const credit = parseSepayCredit(req.body)
      if (credit) await sessionStore.run(null, () => recordSepayCredit(credit))
      res.json({ success: true })
    } catch (error) {
      if (error instanceof AppError && error.code === 'VALIDATION') {
        res.status(400).json({ success: false })
        return
      }
      console.error('[sepay] Đối soát giao dịch thất bại.', (error as { code?: string })?.code)
      res.status(500).json({ success: false })
    }
  }
)

const parseError: ErrorRequestHandler = (error, _req, res, _next) => {
  res.status(error?.status === 413 ? 413 : 400).json({ success: false })
}
sepayWebhook.use(parseError)
