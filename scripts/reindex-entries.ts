import * as path from 'path';
import { eq } from 'drizzle-orm';
import { GoogleGenAI } from '@google/genai';
import { databaseProvider, DrizzleDatabase, entries, GeminiEmbeddingProvider } from '@journ/common';
import { PgVectorSearchProvider, Entry } from '@journ/entries';

// Load environment variables
if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(path.resolve(process.cwd(), '.env'));
  } catch {}
}

const geminiApiKey = process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY : '';
const projectId = process.env.GCP_PROJECT_ID ? process.env.GCP_PROJECT_ID : '';

const ai = projectId
  ? new GoogleGenAI({ vertexai: true, project: projectId, location: process.env.GENAI_LOCATION || 'global' })
  : new GoogleGenAI({ vertexai: false, apiKey: geminiApiKey });

async function run() {
  console.log('--- Starting PostgreSQL pgvector Re-Indexing ---');

  const db = (databaseProvider as any).useFactory() as DrizzleDatabase;
  const embeddingProvider = new GeminiEmbeddingProvider(ai);
  const vectorSearch = new PgVectorSearchProvider(embeddingProvider, db);

  const rows = await db.select().from(entries);
  console.log(`Found ${rows.length} total entries in PostgreSQL.`);

  if (rows.length === 0) {
    console.log('No entries found to index.');
    return;
  }

  let indexedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];

    if (!row.text || row.text.trim().length === 0) {
      console.log(`[${i + 1}/${rows.length}] Skipping entry ${row.id}: empty text.`);
      skippedCount++;
      continue;
    }

    const entry: Entry = {
      id: row.id,
      uid: row.userId,
      date: row.entryDate,
      text: row.text,
      summary: row.summary ?? undefined,
      vectorIndexed: row.vectorIndexed,
      lastAutosaveAt: row.lastAutosaveAt ?? undefined,
      attachments: [],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };

    try {
      await vectorSearch.indexEntry(row.userId, entry);
      await db
        .update(entries)
        .set({ vectorIndexed: true })
        .where(eq(entries.id, row.id));

      indexedCount++;
      console.log(`[${i + 1}/${rows.length}] Stored pgvector embedding for entry ${row.id}`);
    } catch (err: any) {
      failedCount++;
      console.error(`[${i + 1}/${rows.length}] Failed to index entry ${row.id}:`, err.message);
    }
  }

  console.log('\n--- pgvector Re-Indexing Complete ---');
  console.log(`Successfully indexed: ${indexedCount}`);
  console.log(`Skipped (empty text): ${skippedCount}`);
  console.log(`Failed: ${failedCount}`);
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Fatal error during reindexing:', err);
    process.exit(1);
  });
