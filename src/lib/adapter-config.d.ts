// This file extends the AdapterConfig type from "@iobroker/types"
// The keys correspond to "native" in io-package.json
import type { BlacklistEntry, ParserRule } from './types';

// Augment the globally declared type ioBroker.AdapterConfig
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            removePid: boolean;
            txtToday: string;
            txtYesterday: string;
            txtMerge: string;
            jsonColumns: string;
            sortDescending: boolean;
            removeScriptJs: boolean;
            removeOnlyScriptJs: boolean;
            removeCompact: boolean;
            visTables: number;
            updateInterval: number;
            maxLogs: number;
            cssDate: boolean;
            cssSeverity: boolean;
            cssFrom: boolean;
            cssMessage: boolean;
            dateFormat: string;
            textReplaceDate: boolean;
            globalBlacklist: BlacklistEntry[];
            parserRules: ParserRule[];
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
