export * from '@sold-to-everyone/client'
import { getLotDecoder, type Lot } from '@sold-to-everyone/client'

export const decodeLotData = (data: Uint8Array): Lot => getLotDecoder().decode(data)
