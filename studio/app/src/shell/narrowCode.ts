/** The code as a phone shows it (read only): the spaces that line comments up on a wide screen would push each comment
 *  onto lines of its own, so one stays. */
export const narrowCode = (code: string) => code.replace(/(\S)[ \t]{2,}(?=\/\/)/g, '$1 ');
