import "@typespec/http";

using Http;

/**
 * Renamed enum members where a route reads them from text - a query, a header, a form field - and
 * where a default or an override names one. The values are written out in `enumnames.test.ts`.
 */
@service(#{ title: "Enum names on routes" })
namespace EnumRoutes;

/** Strings once encoded, one of them an integer member renamed. */
enum Stock {
  inStock,
  @encodedName("application/json", "discontinued") RETIRED: 2,
}

/** Every integer member renamed: a string enum on the wire. */
enum Binding {
  @encodedName("application/json", "hardcover") HARDCOVER: 1,
  @encodedName("application/json", "paperback") PAPERBACK: 2,
}

/** Codes that read as numbers, renamed from integers: strings on the wire all the same. */
enum Grade {
  @encodedName("application/json", "1") FIRST: 10,
  @encodedName("application/json", "2") SECOND: 20,
}

/** Integers, one renamed only for XML. */
enum Shelf {
  LOWER: 0,
  @encodedName("application/xml", "upper") UPPER: 7,
}

model Order {
  binding: Binding;
  @maxLength(5) note?: string;
}

/** A property an override narrows to one renamed member. */
model HardOrder extends Order {
  binding: Binding.HARDCOVER;
}

model Filter {
  stock: Stock;
  grade: Grade;
  shelf: Shelf;
}

/** Defaults naming renamed members. */
model Preferences {
  binding?: Binding = Binding.PAPERBACK;
  stock?: Stock = Stock.RETIRED;
}

/** A discriminated base dispatched on a renamed integer enum, whose subtypes read `jacket` apart. */
@discriminator("binding")
model Edition {
  binding: Binding;
}

model Hardback extends Edition {
  binding: Binding.HARDCOVER;
  jacket: boolean;
}

model Softback extends Edition {
  binding: Binding.PAPERBACK;
  jacket: string;
}

@route("/search") @get op search(
  @query stock?: Stock,
  @query binding?: Binding,
  @query shelf?: Shelf,
  @query grade?: Grade,
  @query first?: Grade.FIRST,
  @header("x-grade") headerGrade?: Grade,
): void;

@route("/preferences") @post op prefer(@body body: Preferences): void;

@route("/orders") @post op order(@body body: HardOrder): void;

@route("/filters")
@post
op filter(@header contentType: "application/x-www-form-urlencoded", @body body: Filter): void;

@route("/editions")
@post
op edition(@header contentType: "application/x-www-form-urlencoded", @body body: Edition): void;
