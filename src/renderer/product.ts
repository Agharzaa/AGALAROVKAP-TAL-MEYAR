import { useEffect, useState } from 'react';
import { isTrialVersion, productName } from '../contracts/edition';
import { api } from './api';

/** The program's own name and version, as it shows them to the user. */
export function useProduct(): { name: string; version: string; trial: boolean } {
  const [version, setVersion] = useState('');
  useEffect(() => {
    void api
      .version()
      .then(setVersion)
      .catch(() => undefined);
  }, []);
  return { name: productName(version), version, trial: isTrialVersion(version) };
}
