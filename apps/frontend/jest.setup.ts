import '@testing-library/jest-dom';

const mockSessionUser = {
  id: 'mock-user',
  name: null,
  email: null,
  image: null,
};

const mockSessionResult = {
  data: { user: mockSessionUser },
  isPending: false,
  error: null,
};

jest.mock('./src/lib/auth-client', () => ({
  authClient: {
    useSession: jest.fn(() => mockSessionResult),
    signIn: {
      social: jest.fn().mockResolvedValue({ data: null, error: null }),
    },
    signOut: jest.fn().mockResolvedValue({ data: null, error: null }),
  },
}));

jest.mock('next/navigation', () => ({
  useRouter: jest.fn(() => ({
    push: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
  })),
  usePathname: jest.fn(() => ''),
  useSearchParams: jest.fn(() => new URLSearchParams()),
}));

// Mock global fetch to prevent actual network calls during tests
global.fetch = jest.fn().mockResolvedValue({
  ok: true,
  headers: { get: () => null },
  json: async () => ([
    {
      id: "1",
      relativeDate: "YESTERDAY",
      fullDate: "Tuesday, September 3, 2024",
      aiSummary: "Mocked AI summary",
      snippet: "Mocked snippet",
      wordCount: 100,
      readTime: "1 min read",
      attachments: {}
    }
  ])
}) as jest.Mock;
