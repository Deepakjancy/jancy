import { ServiceRuntimeState, ServiceName } from '../shared/types.js';
import { SERVICE_CONFIGS } from './sandbox.js';

export { SERVICE_CONFIGS };
export type ServiceRuntimeMap = Record<ServiceName, ServiceRuntimeState>;
