// Switches pins 5 and 6 together, in one write, over and over.
void setup() {
  DDRD |= 0b01100000;
}
void loop() {
  PORTD |= 0b01100000;
  delayMicroseconds(50);
  PORTD &= ~0b01100000;
  delayMicroseconds(50);
}
