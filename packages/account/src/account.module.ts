import { Module } from '@nestjs/common';
import { CommonModule } from '@journ/common';
import { AccountController } from './presentation/controllers/account.controller';
import { AccountService } from './services/account.service';
import { PostgresAccountRepository } from './infrastructure/repositories/postgres-account.repository';
import { FirebaseAuthProvider } from './infrastructure/providers/firebase-auth.provider';

@Module({
  imports: [CommonModule],
  controllers: [AccountController],
  providers: [
    {
      provide: 'AccountRepository',
      useClass: PostgresAccountRepository,
    },
    {
      provide: 'AuthProvider',
      useClass: FirebaseAuthProvider,
    },
    {
      provide: AccountService,
      useFactory: (repo, auth, entryRepo, vectorSearch) => {
        return new AccountService(repo, auth, entryRepo, vectorSearch);
      },
      inject: [
        'AccountRepository',
        'AuthProvider',
        { token: 'EntryRepository', optional: true },
        { token: 'VectorSearchProvider', optional: true },
      ],
    },
  ],
  exports: [AccountService, 'AccountRepository', 'AuthProvider'],
})
export class AccountModule {}
