import type { PartSet } from '../set.ts'
import battery2sLipo from '../../../parts/battery-2s-lipo/part.json' with { type: 'json' }
import drv8833 from '../../../parts/drv8833/part.json' with { type: 'json' }
import l298n from '../../../parts/l298n/part.json' with { type: 'json' }
import { bipolarDualBridge } from './bipolar-dual-bridge.ts'
import { inputPairBridge } from './input-pair-bridge.ts'
import { resistor } from './resistor.ts'

/** More sensors, drivers, batteries and small electronics. */
export const ELECTRONICS: PartSet = {
  parts: [battery2sLipo, drv8833, l298n],
  models: {
    'bipolar-dual-bridge': bipolarDualBridge,
    'input-pair-bridge': inputPairBridge,
    resistor,
  },
}
