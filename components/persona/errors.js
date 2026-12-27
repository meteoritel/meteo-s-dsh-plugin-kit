export class PersonaOperationError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PersonaOperationError'
    this.code = code
  }
}
