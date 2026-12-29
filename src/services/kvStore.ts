import AsyncStorage from '@react-native-async-storage/async-storage';

export const kvStore = {
  getItem: (key: string) => AsyncStorage.getItem(key),
  setItem: (key: string, value: string) => AsyncStorage.setItem(key, value),
  multiGet: (keys: readonly string[]) => AsyncStorage.multiGet(keys as string[]),
  multiSet: (entries: readonly [string, string][]) =>
    AsyncStorage.multiSet(entries as [string, string][]),
};
