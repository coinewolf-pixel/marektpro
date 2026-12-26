declare module "des.js" {
  interface EdeCipher {
    update(data: number[]): number[];
    final(): number[];
  }
  const des: {
    EDE: { create(options: { type: "encrypt" | "decrypt"; key: number[] }): EdeCipher };
  };
  export default des;
}
