export type FunctionErrorInput = {
  message?: string
  context?: Response
  data?: unknown
}

export async function getFunctionError(error: FunctionErrorInput | null | undefined, data?: unknown): Promise<string> {
  if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
    return data.error
  }
  if (error?.context) {
    try {
      const body = await error.context.clone().json() as { error?: unknown }
      if (typeof body.error === 'string') return body.error
    } catch {
      // Keep the SDK fallback message when the function did not return JSON.
    }
  }
  return error?.message && error.message !== 'Edge Function returned a non-2xx status code'
    ? error.message
    : 'The secure operation could not be completed. Please try again.'
}
