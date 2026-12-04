import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import LoginPage from './page';
import { authClient } from '@/lib/auth-client';

jest.mock('next/navigation', () => ({
  useRouter: jest.fn(() => ({ push: jest.fn() })),
}));

jest.mock('next/link', () => {
  return ({ children, href }: any) => <a href={href}>{children}</a>;
});

describe('Authentication Suite', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (authClient.useSession as jest.Mock).mockReturnValue({
      data: null,
      isPending: false,
      error: null,
    });
  });

  it('T1.1 Rendering: Asserts brand and button render', () => {
    render(<LoginPage />);
    expect(screen.getByText('Journ')).toBeInTheDocument();
    expect(screen.getByText('Continue with Google')).toBeInTheDocument();
    expect(screen.getByText(/Private by design/i)).toBeInTheDocument();
  });

  it('T1.2 Interaction: Simulates click and invokes Better Auth Google social sign-in', async () => {
    render(<LoginPage />);
    const btn = screen.getByRole('button', { name: /Continue with Google/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(authClient.signIn.social).toHaveBeenCalledWith({
        provider: 'google',
        callbackURL: '/',
      });
    });
  });

  it('T1.3 Error State: Displays authentication error when Google sign-in fails', async () => {
    (authClient.signIn.social as jest.Mock).mockResolvedValueOnce({
      error: { message: 'OAuth provider error' },
    });

    render(<LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: /Continue with Google/i }));

    expect(await screen.findByText('OAuth provider error')).toBeInTheDocument();
  });
});
