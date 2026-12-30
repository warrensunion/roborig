// What people call the parts we have. A name in `same` can only mean that part. One in `loose` fits it, but fits others too, so
// going by it is worth a second look. A word in `also` says nothing against it, and can mean it once it's on the robot, but
// doesn't say which part it is.
interface Names { same: string[]; loose: string[]; also?: string[] }
/** The parts that come in the box with a "2WD car kit". */
const KIT = ['kit', 'car kit', '2wd car kit', 'robot kit', 'smart car kit', 'cheap', 'same']

export const NAMES: Readonly<Record<string, Names>> = {
  'chassis-2wd': { same: ['two-wheel chassis', '2wd chassis', '2 wheel chassis', '2-wheel chassis plate'], loose: ['chassis', 'chassis plate', 'robot chassis', 'base plate', 'acrylic plate', 'body plate', 'car chassis'], also: ['plate', 'body', 'frame', 'platform', ...KIT] },
  'arm-base': { same: ['arm base plate'], loose: [] },
  'arm-forearm': { same: ['66 mm forearm'], loose: ['forearm'] },
  'arm-turret': { same: ['turret'], loose: [] },
  'arm-upper': { same: ['100 mm upper arm'], loose: ['upper arm'] },
  'ball-caster': { same: ['caster ball', 'ball castor'], loose: ['caster', 'castor', 'caster wheel', 'castor wheel'], also: ['metal', 'rear support', ...KIT] },
  'battery-2s-18650': { same: ['2 x 18650', '2 18650', '18650 x 2', '2s 18650', '18650 2s', 'two 18650'], loose: ['battery', 'battery pack', 'li-ion pack', 'lithium battery', '7.4 v battery', 'cells'], also: ['battery holder', 'in series', 'with cells'] },
  'battery-2s-lipo': { same: ['2s lipo', '2s lipo battery', 'lipo 2s', '7.4 v lipo', '7.4 v lipo battery'], loose: ['battery', 'battery pack', 'lipo', 'lipo battery', 'lithium polymer battery', '7.4 v battery'], also: ['25c', 'jst', 'xt30', 'xt60', 'deans'] },
  'battery-4xaa': { same: ['4 x AA', '4 AA', 'AA x 4', 'four AA'], loose: ['battery', 'battery pack', 'AA battery pack', '6 v battery', 'batteries'], also: ['alkaline', 'battery holder', 'in series'] },
  'battery-4xaa-used': { same: ['4 x AA half used', '4 x AA used'], loose: ['battery', 'battery pack', 'AA battery pack', 'batteries'], also: ['alkaline', 'battery holder', 'in series'] },
  'supply-5v-10a': { same: ['5 V 10 A power supply', '5 V 10 A supply', '5 V 10 A adapter'], loose: ['power supply', '5 v supply', '5 v power supply', 'mains adapter', 'wall adapter'] },
  'gripper-parallel': { same: ['two-jaw parallel gripper'], loose: ['gripper', 'claw'] },
  'gripper-bare': { same: ['bare gripper'], loose: ['gripper'] },
  'hc-sr04': { same: ['hcsr04', 'sr04'], loose: ['ultrasonic sensor', 'ultrasonic distance sensor', 'distance sensor', 'ultrasonic rangefinder', 'ultrasonic', 'sonar', 'sensor'] },
  'servo-mg90s': { same: ['mg90s', 'mg 90 s'], loose: ['micro servo', 'servo', 'servo motor', 'mg90'], also: ['tower pro'] },
  'servo-sg90': { same: ['sg90', 'sg 90'], loose: ['micro servo', 'servo', 'servo motor', '9 g servo'], also: ['tower pro'] },
  'servo-mg996r': { same: ['mg996r', 'mg 996 r'], loose: ['servo', 'servo motor', 'standard servo', 'mg996'], also: ['tower pro'] },
  drv8833: { same: ['drv8833', 'drv 8833'], loose: ['motor driver', 'driver', 'dual motor driver', 'h-bridge', 'motor controller'], also: ['breakout', 'carrier'] },
  l298n: { same: ['l298n', 'l298', 'l 298 n'], loose: ['motor driver', 'driver', 'dual motor driver', 'h-bridge', 'motor controller', 'motor shield'], also: ['red', 'heat sink', 'heatsink', ...KIT] },
  tb6612fng: { same: ['tb6612', 'tb6612fng'], loose: ['motor driver', 'driver', 'dual motor driver', 'h-bridge', 'motor controller'], also: ['breakout'] },
  'tt-motor': { same: ['tt motor', 'tt gear motor', 'tt gearmotor', 'tt dc motor', 'tt gear motor 1:48'], loose: ['gear motor', 'gearmotor', 'geared motor', 'dc motor', 'dc gear motor', 'motor', 'yellow motor'], also: ['gearbox', '3-6 v', ...KIT] },
  'uno-r3': { same: ['arduino uno', 'arduino uno r3', 'arduino uno rev3', 'uno r3', 'uno'], loose: ['arduino', 'arduino board', 'microcontroller', 'microcontroller board', 'controller'], also: ['rev3'] },
  'wheel-tt': { same: ['63 mm wheel', 'tt wheel', 'tt motor wheel', '63 mm tt wheel'], loose: ['wheel', 'rubber wheel', 'robot wheel', 'tyre', 'tire'], also: ['diameter', 'dia', 'plastic', ...KIT] },
}

/** The sides of a part that people name to say which way it's turned, and which way each faces before it's turned. */
export const SIDES: Readonly<Record<string, Readonly<Record<string, 'ahead' | 'back' | 'left' | 'right'>>>> = {
  'uno-r3': { usb: 'back', socket: 'back', port: 'back', jack: 'back', plug: 'back', power: 'back', connector: 'back' },
  l298n: { sink: 'ahead', heatsink: 'ahead', pin: 'back', input: 'back', power: 'back' },
  tb6612fng: { motor: 'right', output: 'right', pin: 'right' },
  'hc-sr04': { eye: 'ahead', transducer: 'ahead', sensor: 'ahead' },
  'battery-2s-18650': { wire: 'back', lead: 'back' },
  'battery-2s-lipo': { wire: 'back', lead: 'back' },
  'battery-4xaa': { wire: 'back', lead: 'back' },
  'battery-4xaa-used': { wire: 'back', lead: 'back' },
}

/** Words that say nothing about which part it is. */
export const FILLER = new Set(['a', 'an', 'the', 'and', 'with', 'for', 'of', 'to', 'in', 'from', 'my', 'our', 'one', 'module', 'board', 'part', 'type', 'style', 'pcs', 'pc', 'piece', 'generic', 'standard', 'model', 'version', 'x', 'dc'])
