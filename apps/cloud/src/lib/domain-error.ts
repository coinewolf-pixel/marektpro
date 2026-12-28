export class DomainError extends Error {
  status: number;
  messageHy?: string;
  messageRu?: string;
  constructor(message: string, status = 400, messageHy?: string, messageRu?: string) {
    super(message);
    this.status = status;
    this.messageHy = messageHy;
    this.messageRu = messageRu;
  }
}
