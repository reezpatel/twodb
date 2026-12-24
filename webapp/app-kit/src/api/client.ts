/** The id of a `T`. The generated files next to this one need the name. */
export type Id<T extends string> = string & { readonly __id?: T };
