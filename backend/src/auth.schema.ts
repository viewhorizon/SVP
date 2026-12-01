import { z } from 'zod';

export const profileRegistrationSchema = z
  .object({
    email: z.string().trim().email().toLowerCase(),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(24)
      .regex(/^[a-z0-9_]+$/, 'Usa letras, números y guion bajo'),
    fullName: z.string().trim().min(2).max(120),
    businessName: z.string().trim().min(2).max(120),
    originType: z.enum(['domain', 'location', 'business']),
    originValue: z.string().trim().min(2).max(190),
    workPerformed: z.string().trim().min(3).max(500),
    termsAccepted: z.literal(true),
  })
  .strict();

export type ProfileRegistrationInput = z.infer<typeof profileRegistrationSchema>;
