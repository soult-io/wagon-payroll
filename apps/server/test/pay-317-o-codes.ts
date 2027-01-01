/** PAY-317 M2 — what the owner confirms about their own copies. Test-only; synthetic. */

export const COPIES = "own_copies_as_filed";
export const WRITTEN = "corrected_written";
/** What is asked: always, and when an older copy differs. */
export const PLAIN = [COPIES];
export const MARKED = [COPIES, WRITTEN];
