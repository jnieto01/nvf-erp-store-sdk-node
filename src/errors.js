/** Base de los errores de la librería. */
export class NvfError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** El ERP rechazó el aviso (4xx salvo 408 y 429): reintentar no lo arregla. */
export class RejectedError extends NvfError {
  /**
   * @param {number} status
   * @param {string} eventId
   */
  constructor(status, eventId) {
    super(`NVF ERP rechazó el aviso ${eventId} con ${status}`);
    this.status = status;
    this.eventId = eventId;
  }
}

/**
 * No se pudo entregar después de todos los intentos. Guardar eventId y body y reenviarlos
 * después con client.resend(eventId, body): el ERP no aplica dos veces el mismo id.
 */
export class UnavailableError extends NvfError {
  /**
   * @param {string} eventId
   * @param {string} body
   * @param {number} attempts
   * @param {number} lastStatus 0 si no hubo respuesta
   * @param {unknown} [cause]
   */
  constructor(eventId, body, attempts, lastStatus, cause) {
    const why = lastStatus > 0 ? `respondió ${lastStatus}` : 'no respondió';
    super(`NVF ERP ${why} tras ${attempts} intentos (aviso ${eventId})`, cause === undefined ? undefined : { cause });
    this.eventId = eventId;
    this.body = body;
    this.attempts = attempts;
    this.lastStatus = lastStatus;
  }
}

/** Un aviso recibido que no viene del ERP o no se puede leer. */
export class InvalidNoticeError extends NvfError {
  static SIGNATURE = 'signature';
  static TIMESTAMP = 'timestamp';
  static VERSION = 'version';
  static BODY = 'body';

  /** @param {'signature'|'timestamp'|'version'|'body'} reason */
  constructor(reason) {
    super(`Aviso de NVF ERP rechazado: ${reason}`);
    this.reason = reason;
  }
}

/** El transporte no obtuvo respuesta (red, DNS, tiempo agotado). */
export class TransportError extends NvfError {}
