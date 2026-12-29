// Recognition runs in this worker, so that it never blocks the product's page.

import { createEngine, gunzip } from './engine.ts'
import type { FromWorker, ToWorker } from './messages.ts'
import { workerSession } from './session.ts'

const port = self as unknown as { postMessage(message: FromWorker): void; onmessage: (event: { data: ToWorker }) => void }

const handle = workerSession(
  async ({ wasm, model, vad }) => createEngine(wasm, await gunzip(model), await gunzip(vad)),
  (message) => port.postMessage(message),
)
port.onmessage = ({ data }) => void handle(data)
