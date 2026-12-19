declare module 'draco3dgltf' {
  const draco3d: {
    createDecoderModule: (opts?: unknown) => Promise<unknown>;
    createEncoderModule: (opts?: unknown) => Promise<unknown>;
  };
  export default draco3d;
}
