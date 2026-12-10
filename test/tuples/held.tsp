import "@typespec/http";

using Http;

/**
 * A model reached only through a tuple in a create body. At 3.1 openapi3 writes it from that
 * reference, its properties read at `Create`; at 3.0 a tuple is `items: {}` and reaches nothing, so
 * it is published as declared.
 */
@service(#{ title: "Held by a tuple" })
namespace HeldByTuple;

model Author {
  @visibility(Lifecycle.Read) id: string;
  name: string;
}

model Shelf {
  @visibility(Lifecycle.Create) secret: string;
  pair: [Author, Author];
}

@route("/shelves") @post op create(@body body: Shelf): void;
