declare module 'js-aruco2' {
  export interface ArucoPoint { x: number; y: number }
  export interface ArucoMarker { id: number; corners: ArucoPoint[]; hammingDistance: number }
  export interface ArucoImage { width: number; height: number; data: Uint8ClampedArray }
  export const AR: {
    Detector: new (config?: { dictionaryName?: string; maxHammingDistance?: number }) => {
      detect(image: ArucoImage): ArucoMarker[];
    };
    Dictionary: new (name: string) => { generateSVG(id: number): string; codeList: unknown[] };
  };
  const _default: { AR: typeof AR };
  export default _default;
}
