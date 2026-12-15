import { argon2, type KdfParams } from "./kdf";

self.onmessage = async (event: MessageEvent<{ password: string; params: KdfParams }>) => {
  try {
    const key = await argon2(event.data.password, event.data.params);
    self.postMessage({ key });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
