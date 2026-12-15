package com.descontobom.manager

/** A API garante o link de afiliado; o preço e condições devem ser os visíveis na página. */
object StoreApiVision {
    fun merge(api: Product, visual: Product): Product = api.copy(
        discountedPrice = visual.discountedPrice,
        fullPrice = visual.fullPrice,
        description = visual.description.takeIf { it.length > api.description.length } ?: api.description,
        coupon = visual.coupon,
        tags = Tagging.merge(api.tags, visual.tags),
        imageOpenGraph = visual.imageOpenGraph,
        imageScreenshot = visual.imageScreenshot,
    )
}
