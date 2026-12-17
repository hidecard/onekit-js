interface RequestOptions {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
    headers?: {
        [key: string]: string;
    };
    body?: any;
    timeout?: number;
    retries?: number;
    retryDelay?: number;
    onProgress?: (progress: number) => void;
    /**
     * Cancels the request: aborts the in-flight XHR, clears the timeout and
     * any pending retry backoff, and rejects with an `AbortError`. An
     * already-aborted signal rejects before any request is opened, and no
     * retry is attempted after an abort.
     */
    signal?: AbortSignal;
    /**
     * Opt-in: also retry non-idempotent methods (POST/PATCH). By default only
     * idempotent methods (GET/PUT/DELETE) are retried, and only for network
     * errors, timeouts, HTTP 429, and HTTP 5xx — other 4xx responses are
     * never retried.
     */
    retryNonIdempotent?: boolean;
}
interface ResponseData {
    status: number;
    statusText: string;
    headers: {
        [key: string]: string;
    };
    data: any;
    url: string;
}
export declare function request(url: string, options?: RequestOptions): Promise<ResponseData>;
export declare function get(url: string, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<ResponseData>;
export declare function post(url: string, data?: any, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<ResponseData>;
export declare function put(url: string, data?: any, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<ResponseData>;
export declare function del(url: string, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<ResponseData>;
export declare function patch(url: string, data?: any, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<ResponseData>;
export declare class API {
    private baseURL;
    private defaultOptions;
    constructor(baseURL: string, defaultOptions?: RequestOptions);
    private buildURL;
    private mergeOptions;
    get(endpoint: string, options?: RequestOptions): Promise<ResponseData>;
    post(endpoint: string, data?: any, options?: RequestOptions): Promise<ResponseData>;
    put(endpoint: string, data?: any, options?: RequestOptions): Promise<ResponseData>;
    delete(endpoint: string, options?: RequestOptions): Promise<ResponseData>;
    patch(endpoint: string, data?: any, options?: RequestOptions): Promise<ResponseData>;
}
export {};
