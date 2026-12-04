export const apiClient = async (endpoint: string, options: RequestInit = {}) => {
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  const response = await fetch(endpoint, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (response.status === 401) {
    throw new Error('Unauthorized: Session expired or missing');
  }

  // We do not parse json here so we can support streaming and raw responses
  // But we throw on HTTP errors
  if (!response.ok) {
    throw new Error(`API Error: ${response.statusText}`);
  }

  return response;
};
