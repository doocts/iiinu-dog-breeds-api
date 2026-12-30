// A Text module (Wrangler's default rule for .txt): the file's contents as a string.
declare module "*.txt" {
  const text: string;
  export default text;
}
