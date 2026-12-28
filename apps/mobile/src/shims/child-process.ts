function missing(): never {
  throw new Error("Not available on Android");
}
export { missing as execFile, missing as spawn };
