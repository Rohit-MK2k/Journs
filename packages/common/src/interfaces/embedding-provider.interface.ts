/** Abstract contract for generating numeric vector embeddings from text. */
export interface EmbeddingProvider {
  /** Canonical model identifier stored alongside vectors (e.g. 'gemini-embedding-2:768'). */
  readonly canonicalModel: string;

  /** Generate an embedding vector for the given text, returning [] on empty/failure. */
  embed(text: string): Promise<number[]>;
}
