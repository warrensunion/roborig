// Counts a quadrature encoder on pins 2 and 3, four counts a pulse, and prints the total ten times a second.
volatile long count = 0;
volatile byte last = 0;
void edge() {
  byte now = ((PIND >> 2) & 1) << 1 | ((PIND >> 3) & 1);
  // Forward, H2 is high when H1 rises: 01, 11, 10, 00.
  static const signed char step[16] = {0, 1, -1, 0, -1, 0, 0, 1, 1, 0, 0, -1, 0, -1, 1, 0};
  count += step[last << 2 | now];
  last = now;
}
void setup() {
  Serial.begin(115200);
  last = ((PIND >> 2) & 1) << 1 | ((PIND >> 3) & 1);
  attachInterrupt(digitalPinToInterrupt(2), edge, CHANGE);
  attachInterrupt(digitalPinToInterrupt(3), edge, CHANGE);
}
void loop() {
  noInterrupts();
  long c = count;
  interrupts();
  Serial.println(c);
  delay(100);
}
