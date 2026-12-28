declare module 'colorthief/dist/color-thief.mjs' {
  export default class ColorThief {
    getPalette(source: HTMLImageElement, count: number, quality?: number): number[][]
  }
}
