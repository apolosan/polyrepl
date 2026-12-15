export interface BlockLike {
    id: string;
    role: string;
    protected: boolean;
}
export declare function isUserMessageProtected(block: BlockLike): boolean;
export declare function protectUserMessages<T extends BlockLike>(blocks: T[]): T[];
export declare function canEditBlock(block: BlockLike, _intent: string): boolean;
export declare function countUserBlocks(blocks: BlockLike[]): number;
