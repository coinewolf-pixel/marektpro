/** Весы на COM-порту бывают только у компьютера; весовые этикетки телефон читает как обычный штрихкод. */
export class SerialPort {
  constructor() {
    throw new Error("COM ports are not available on Android");
  }
}
