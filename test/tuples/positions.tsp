import "@typespec/http";
import "@typespec/openapi3";

using Http;

/**
 * A `null` beside a reference, which the OpenAPI 3.0 document refuses wherever it publishes it. In a
 * property it is published; in a tuple's position it is not, since 3.0 publishes a tuple as
 * `items: {}` beside its length.
 */
@service(#{ title: "Shapes" })
namespace Shapes;

model Point {
  x: int32;
}

/** Sent in a body: its tuples are on the wire, and its `point` is published at every version. */
model Shape {
  origin: [Point | null];
  layout: [{ point: Point | null }];
  point?: Point | null;
}

/**
 * Reached by no operation: its tuples are checked against nothing on the wire. `Mark` is a component
 * every document publishes, however a position names it, and its `origin` with it.
 */
model Layout {
  origin: [Point | null, string];
  marks?: [Mark];
}

model Mark {
  origin?: Point | null;
}

@route("/shapes") @post op create(@body body: Shape): void;
