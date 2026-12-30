import type { PartSet } from '../set.ts'
import battery2sLipo from '../../../parts/battery-2s-lipo/part.json' with { type: 'json' }
import button from '../../../parts/button-6mm/part.json' with { type: 'json' }
import buzzer5v from '../../../parts/buzzer-5v/part.json' with { type: 'json' }
import drv8833 from '../../../parts/drv8833/part.json' with { type: 'json' }
import hx711 from '../../../parts/hx711/part.json' with { type: 'json' }
import l298n from '../../../parts/l298n/part.json' with { type: 'json' }
import ledRed from '../../../parts/led-red-5mm/part.json' with { type: 'json' }
import lineSensor from '../../../parts/line-sensor/part.json' with { type: 'json' }
import loadCell5kg from '../../../parts/load-cell-5kg/part.json' with { type: 'json' }
import potentiometer10k from '../../../parts/potentiometer-10k/part.json' with { type: 'json' }
import resistor10k from '../../../parts/resistor-10k/part.json' with { type: 'json' }
import resistor1k from '../../../parts/resistor-1k/part.json' with { type: 'json' }
import resistor220 from '../../../parts/resistor-220/part.json' with { type: 'json' }
import scalePlate from '../../../parts/scale-plate/part.json' with { type: 'json' }
import standoff30 from '../../../parts/standoff-30/part.json' with { type: 'json' }
import ttMotorEncoder from '../../../parts/tt-motor-encoder/part.json' with { type: 'json' }
import { bipolarDualBridge } from './bipolar-dual-bridge.ts'
import { bridgeAmplifier } from './bridge-amplifier.ts'
import { buzzer } from './buzzer.ts'
import { encoderGearmotor } from './encoder-gearmotor.ts'
import { inputPairBridge } from './input-pair-bridge.ts'
import { led } from './led.ts'
import { loadCell } from './load-cell.ts'
import { potentiometer } from './potentiometer.ts'
import { pushButton } from './push-button.ts'
import { reflectiveSensor } from './reflective-sensor.ts'
import { resistor } from './resistor.ts'

/** More sensors, drivers, batteries and small electronics. */
export const ELECTRONICS: PartSet = {
  parts: [
    battery2sLipo, button, buzzer5v, drv8833, hx711, l298n, ledRed, lineSensor, loadCell5kg, potentiometer10k,
    resistor220, resistor1k, resistor10k, scalePlate, standoff30, ttMotorEncoder,
  ],
  models: {
    'bipolar-dual-bridge': bipolarDualBridge,
    'bridge-amplifier': bridgeAmplifier,
    buzzer,
    'encoder-gearmotor': encoderGearmotor,
    'input-pair-bridge': inputPairBridge,
    led,
    'load-cell': loadCell,
    potentiometer,
    'push-button': pushButton,
    'reflective-sensor': reflectiveSensor,
    resistor,
  },
}
