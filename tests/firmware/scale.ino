// Reads an HX711 on pins 4 (data) and 5 (clock), and prints each reading.
void setup() {
  Serial.begin(115200);
  pinMode(5, OUTPUT);
  pinMode(4, INPUT);
}
void loop() {
  while (digitalRead(4)) {}
  long value = 0;
  noInterrupts();
  for (byte i = 0; i < 24; i++) {
    digitalWrite(5, HIGH);
    value = value << 1 | digitalRead(4);
    digitalWrite(5, LOW);
  }
  digitalWrite(5, HIGH);
  digitalWrite(5, LOW);
  interrupts();
  if (value & 0x800000) value |= 0xFF000000;
  Serial.println(value);
}
