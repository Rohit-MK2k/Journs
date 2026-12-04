import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  doublePrecision,
  jsonb,
  vector,
  index,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

/** Users table - formatted for compatibility with Better Auth identity schema */
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').unique(),
  name: text('name'),
  image: text('image'),
  emailVerified: boolean('email_verified').default(false),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

/** Journal entries table */
export const entries = pgTable('entries', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  entryDate: timestamp('entry_date', { withTimezone: true, mode: 'date' }).notNull(),
  text: text('text').notNull(),
  summary: text('summary'),
  vectorIndexed: boolean('vector_indexed').default(false).notNull(),
  lastAutosaveAt: timestamp('last_autosave_at', { withTimezone: true, mode: 'date' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

/** Normalized photo attachments */
export const entryPhotos = pgTable('entry_photos', {
  id: text('id').primaryKey(),
  entryId: text('entry_id')
    .notNull()
    .references(() => entries.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  filePath: text('file_path'),
  url: text('url').notNull(),
  width: integer('width'),
  height: integer('height'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

/** Normalized voice recording attachments */
export const entryVoices = pgTable('entry_voices', {
  id: text('id').primaryKey(),
  entryId: text('entry_id')
    .notNull()
    .references(() => entries.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  filePath: text('file_path'),
  url: text('url').notNull(),
  duration: integer('duration'),
  transcript: text('transcript'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

/** Normalized location attachments */
export const entryLocations = pgTable('entry_locations', {
  id: text('id').primaryKey(),
  entryId: text('entry_id')
    .notNull()
    .references(() => entries.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  locationLabel: text('location_label'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

/** Staged pending attachments before entry finalization */
export const pendingAttachments = pgTable('pending_attachments', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  filePath: text('file_path').notNull(),
  publicUrl: text('public_url').notNull(),
  contentType: text('content_type'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

/** Conversational assistant chat message history */
export const chatMessages = pgTable('chat_messages', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  content: text('content').notNull(),
  mode: text('mode'),
  draftedEntryId: text('drafted_entry_id').references(() => entries.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

/** AI-synthesized longitudinal habit memory */
export const habitMemories = pgTable('habit_memories', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  topics: text('topics').array().notNull(),
  frequency: text('frequency').notNull(),
  tone: text('tone').notNull(),
  writingHabits: jsonb('writing_habits').$type<Record<string, any>>(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
    .defaultNow()
    .notNull(),
});

/** Normalized pgvector embeddings for semantic search */
export const entryEmbeddings = pgTable(
  'entry_embeddings',
  {
    entryId: text('entry_id')
      .primaryKey()
      .references(() => entries.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    embedding: vector('embedding', { dimensions: 768 }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('entry_embeddings_hnsw_idx').using(
      'hnsw',
      table.embedding.op('vector_cosine_ops'),
    ),
    index('entry_embeddings_user_model_idx').on(table.userId, table.model),
  ],
);

/** Better Auth active user sessions */
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)],
);

/** Better Auth linked external OAuth/credential accounts */
export const accounts = pgTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', {
      withTimezone: true,
      mode: 'date',
    }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', {
      withTimezone: true,
      mode: 'date',
    }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('accounts_user_id_idx').on(table.userId),
    index('accounts_provider_account_idx').on(table.providerId, table.accountId),
  ],
);

/** Better Auth ephemeral OAuth state and PKCE verification tokens */
export const verifications = pgTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('verifications_identifier_idx').on(table.identifier)],
);

/** Relations definitions for Drizzle relational queries */
export const usersRelations = relations(users, ({ many, one }) => ({
  sessions: many(sessions),
  accounts: many(accounts),
  entries: many(entries),
  pendingAttachments: many(pendingAttachments),
  chatMessages: many(chatMessages),
  entryEmbeddings: many(entryEmbeddings),
  habitMemory: one(habitMemories, {
    fields: [users.id],
    references: [habitMemories.userId],
  }),
}));

export const entriesRelations = relations(entries, ({ one, many }) => ({
  user: one(users, {
    fields: [entries.userId],
    references: [users.id],
  }),
  embedding: one(entryEmbeddings, {
    fields: [entries.id],
    references: [entryEmbeddings.entryId],
  }),
  photos: many(entryPhotos),
  voices: many(entryVoices),
  locations: many(entryLocations),
  chatMessages: many(chatMessages),
}));

export const entryPhotosRelations = relations(entryPhotos, ({ one }) => ({
  entry: one(entries, {
    fields: [entryPhotos.entryId],
    references: [entries.id],
  }),
  user: one(users, {
    fields: [entryPhotos.userId],
    references: [users.id],
  }),
}));

export const entryVoicesRelations = relations(entryVoices, ({ one }) => ({
  entry: one(entries, {
    fields: [entryVoices.entryId],
    references: [entries.id],
  }),
  user: one(users, {
    fields: [entryVoices.userId],
    references: [users.id],
  }),
}));

export const entryLocationsRelations = relations(entryLocations, ({ one }) => ({
  entry: one(entries, {
    fields: [entryLocations.entryId],
    references: [entries.id],
  }),
  user: one(users, {
    fields: [entryLocations.userId],
    references: [users.id],
  }),
}));

export const pendingAttachmentsRelations = relations(pendingAttachments, ({ one }) => ({
  user: one(users, {
    fields: [pendingAttachments.userId],
    references: [users.id],
  }),
}));

export const chatMessagesRelations = relations(chatMessages, ({ one }) => ({
  user: one(users, {
    fields: [chatMessages.userId],
    references: [users.id],
  }),
  draftedEntry: one(entries, {
    fields: [chatMessages.draftedEntryId],
    references: [entries.id],
  }),
}));

export const habitMemoriesRelations = relations(habitMemories, ({ one }) => ({
  user: one(users, {
    fields: [habitMemories.userId],
    references: [users.id],
  }),
}));

export const entryEmbeddingsRelations = relations(entryEmbeddings, ({ one }) => ({
  entry: one(entries, {
    fields: [entryEmbeddings.entryId],
    references: [entries.id],
  }),
  user: one(users, {
    fields: [entryEmbeddings.userId],
    references: [users.id],
  }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, {
    fields: [accounts.userId],
    references: [users.id],
  }),
}));
