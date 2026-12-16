import { SetMetadata } from '@nestjs/common';

export const ALLOW_PENDING_ACTIVATION_KEY = 'allow_pending_activation';

/** Marks an authenticated endpoint as accessible while mustChangePassword is true. */
export const AllowPendingActivation = () => SetMetadata(ALLOW_PENDING_ACTIVATION_KEY, true);
