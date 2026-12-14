export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  timestamp: string;
  readAt?: string;
}

export type ThreadItem =
  | { kind: 'message'; message: Message }
  /** `key`: fecha local `YYYY-M-D`, estable entre páginas para el `track`. */
  | { kind: 'day'; key: string; label: string };
