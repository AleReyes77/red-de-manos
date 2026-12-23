// Solo lo que usa Red de Manos, para que el revisor de tipos no lea la librería entera.
export interface Punto { x: number; y: number; z: number; visibility?: number }
export class FilesetResolver { static forVisionTasks(ruta: string, modulo?: boolean): Promise<unknown>; }
export class HolisticLandmarker {
  static createFromOptions(archivos: unknown, opciones: Record<string, unknown>): Promise<HolisticLandmarker>;
  detectForVideo(imagen: ImageBitmap | HTMLVideoElement, t: number): any;
  close(): void;
}
