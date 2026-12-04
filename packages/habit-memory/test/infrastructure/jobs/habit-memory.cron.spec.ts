import { Test, TestingModule } from '@nestjs/testing';
import { DATABASE_CONNECTION, users } from '@journ/common';
import { HabitMemoryCronService } from '@journ/habit-memory/infrastructure/jobs/habit-memory.cron';
import { HabitMemoryService } from '@journ/habit-memory/services/habit-memory.service';

describe('HabitMemoryCronService', () => {
  let cronService: HabitMemoryCronService;
  let service: jest.Mocked<HabitMemoryService>;
  let selectMock: jest.Mock;
  let fromMock: jest.Mock;

  beforeEach(async () => {
    const mockService = {
      refreshMemory: jest.fn(),
    };
    fromMock = jest.fn();
    selectMock = jest.fn().mockReturnValue({ from: fromMock });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HabitMemoryCronService,
        {
          provide: HabitMemoryService,
          useValue: mockService,
        },
        {
          provide: DATABASE_CONNECTION,
          useValue: { select: selectMock },
        },
      ],
    }).compile();

    cronService = module.get(HabitMemoryCronService);
    service = module.get(HabitMemoryService);
  });

  it('should refresh memory for all PostgreSQL users', async () => {
    fromMock.mockResolvedValue([{ id: 'user1' }, { id: 'user2' }]);

    await cronService.refreshAllUsersHabitMemory();

    expect(selectMock).toHaveBeenCalledWith({ id: users.id });
    expect(fromMock).toHaveBeenCalledWith(users);
    expect(service.refreshMemory).toHaveBeenCalledWith('user1');
    expect(service.refreshMemory).toHaveBeenCalledWith('user2');
  });

  it('should complete gracefully when zero users exist in PostgreSQL', async () => {
    fromMock.mockResolvedValue([]);

    await expect(cronService.refreshAllUsersHabitMemory()).resolves.not.toThrow();
    expect(service.refreshMemory).not.toHaveBeenCalled();
  });

  it('should continue refreshing subsequent users if an individual user refresh fails', async () => {
    fromMock.mockResolvedValue([{ id: 'fail-user' }, { id: 'success-user' }]);

    service.refreshMemory
      .mockRejectedValueOnce(new Error('AI provider timeout'))
      .mockResolvedValueOnce({} as any);

    await expect(cronService.refreshAllUsersHabitMemory()).resolves.not.toThrow();

    expect(service.refreshMemory).toHaveBeenCalledWith('fail-user');
    expect(service.refreshMemory).toHaveBeenCalledWith('success-user');
  });

  it('should handle database query failure gracefully', async () => {
    fromMock.mockRejectedValue(new Error('PostgreSQL unavailable'));

    await expect(cronService.refreshAllUsersHabitMemory()).resolves.not.toThrow();
    expect(service.refreshMemory).not.toHaveBeenCalled();
  });
});
