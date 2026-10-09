// src/clm/user-message-guard.ts
// RF-CLM-030: protect user messages always (block redaction).
export interface BlockLike {
  id: string;
  role: string;
  protected: boolean;
}

export function isUserMessageProtected(block: BlockLike): boolean {
  return block.role === "user";
}

export function protectUserMessages<T extends BlockLike>(blocks: T[]): T[] {
  return blocks.map((b) => b.role === "user" ? { ...b, protected: true } : b);
}

export function canEditBlock(block: BlockLike, _intent: string): boolean {
  if (isUserMessageProtected(block)) return false;
  return true;
}

export function countUserBlocks(blocks: BlockLike[]): number {
  return blocks.filter((b) => b.role === "user").length;
}
