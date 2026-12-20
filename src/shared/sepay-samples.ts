import type { SepayTuitionEvent, SepayTuitionOutcome } from './types/sepay'

function sample(
  id: string,
  transactionReference: string,
  time: string,
  amount: number,
  outcome: SepayTuitionOutcome,
  reference: string | null,
  content: string
): SepayTuitionEvent {
  return {
    id,
    transactionDate: `2026-09-05 ${time}`,
    transactionReference,
    amount,
    outcome,
    reference,
    content: reference ? `${content} ${reference}` : content,
    paymentId: null,
    paymentCode: null,
    resolution: null,
    resolutionNote: null,
    resolvedAt: null,
    resolvedByName: null
  }
}

export const sampleReferences = {
  paid: 'HP02AFB9D9A466FBD5',
  pending: 'HP61137035A9531214',
  changed: 'HP0CDA01CBB82871CA'
}
const { paid, pending, changed } = sampleReferences

export const sepaySamples = [
  sample(
    '74433',
    'FT26377016521',
    '10:42:15',
    1_200_000,
    'already_paid',
    paid,
    'Chuyen lai hoc phi'
  ),
  sample('63448', 'FT26522435525', '10:31:47', 1_200_000, 'matched', paid, 'Hoc phi lop Anh'),
  sample('50890', 'FT26189061557', '10:08:26', 900_000, 'amount_mismatch', pending, 'Dong hoc phi'),
  sample(
    '47707',
    'FT26120343444',
    '09:55:02',
    1_500_000,
    'balance_changed',
    changed,
    'Hoc phi thang 9'
  ),
  sample(
    '44926',
    'FT26518171577',
    '09:43:11',
    2_700_000,
    'reference_ambiguous',
    null,
    `${pending} ${changed}`
  ),
  sample(
    '44726',
    'FT26818719367',
    '09:21:52',
    800_000,
    'reference_unknown',
    'HPD9C76E50390F8331',
    'Lop Toan'
  ),
  sample(
    '38034',
    'FT26484812159',
    '09:04:33',
    750_000,
    'reference_missing',
    null,
    'Hoc phi Nguyen Van An'
  ),
  sample(
    '27024',
    'FT26140493284',
    '08:45:07',
    1_200_000,
    'before_request',
    pending,
    'Hoc phi lop Tin'
  )
]
