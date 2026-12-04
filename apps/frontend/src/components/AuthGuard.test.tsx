import { render, screen } from '@testing-library/react';
import AuthGuard from './AuthGuard';
import { useRouter } from 'next/navigation';
import { authClient } from '@/lib/auth-client';

jest.mock('next/navigation', () => ({
  useRouter: jest.fn(),
}));

describe('Suite 7: Protected Routes & Auth Guards', () => {
  const mockPush = jest.fn();

  beforeEach(() => {
    (useRouter as jest.Mock).mockReturnValue({ push: mockPush });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('T7.1 Unauthenticated Redirect: Redirects to /login if no session user exists', () => {
    (authClient.useSession as jest.Mock).mockReturnValueOnce({
      data: null,
      isPending: false,
      error: null,
    });

    render(
      <AuthGuard>
        <div>Protected Content</div>
      </AuthGuard>,
    );

    expect(mockPush).toHaveBeenCalledWith('/login');
    expect(screen.queryByText('Protected Content')).not.toBeInTheDocument();
  });

  it('T7.2 Authenticated Access: Renders children if session user exists', () => {
    (authClient.useSession as jest.Mock).mockReturnValueOnce({
      data: { user: { id: '123', email: 'test@example.com' } },
      isPending: false,
      error: null,
    });

    render(
      <AuthGuard>
        <div>Protected Content</div>
      </AuthGuard>,
    );

    expect(screen.getByText('Protected Content')).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('T7.3 Pending Session: Renders nothing and does not redirect while session is loading', () => {
    (authClient.useSession as jest.Mock).mockReturnValueOnce({
      data: null,
      isPending: true,
      error: null,
    });

    render(
      <AuthGuard>
        <div>Protected Content</div>
      </AuthGuard>,
    );

    expect(screen.queryByText('Protected Content')).not.toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });
});
