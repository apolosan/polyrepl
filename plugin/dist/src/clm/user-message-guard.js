export function isUserMessageProtected(block) {
    return block.role === "user";
}
export function protectUserMessages(blocks) {
    return blocks.map((b) => b.role === "user" ? { ...b, protected: true } : b);
}
export function canEditBlock(block, _intent) {
    if (isUserMessageProtected(block))
        return false;
    return true;
}
export function countUserBlocks(blocks) {
    return blocks.filter((b) => b.role === "user").length;
}
