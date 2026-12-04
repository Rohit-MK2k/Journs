import { apiClient } from './apiClient';

describe('Suite 6: API Client & Session Credentials', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it('T6.1 Credential Forwarding: Sends requests with credentials include and JSON headers', async () => {
    await apiClient('/api/test');

    expect(global.fetch).toHaveBeenCalledWith(
      '/api/test',
      expect.objectContaining({
        credentials: 'include',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
        }),
      }),
    );
  });

  it('T6.2 Unauthenticated Rejection: Throws unauthorized error on 401 response', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
    });

    await expect(apiClient('/api/test')).rejects.toThrow(
      'Unauthorized: Session expired or missing',
    );
  });

  it('T6.3 HTTP Error Handling: Throws API error on non-OK responses', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
    });

    await expect(apiClient('/api/test')).rejects.toThrow(
      'API Error: Internal Server Error',
    );
  });
});
