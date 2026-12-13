package com.descontobom.manager

/** Regiões normalizadas de um mesmo print: imagem do produto e preço visível. */
internal object OfferCropBounds {
    data class Box(val screen: Int, val left: Int, val top: Int, val right: Int, val bottom: Int) {
        fun valid() = screen > 0 && left >= 0 && top >= 0 && right <= 1000 && bottom <= 1000 && left < right && top < bottom
    }
    fun combined(image: Box, price: Box): Box? {
        if (!image.valid() || !price.valid() || image.screen != price.screen) return null
        val area = Box(image.screen, minOf(image.left, price.left), minOf(image.top, price.top), maxOf(image.right, price.right), maxOf(image.bottom, price.bottom))
        // Caixa quase integral sugere erro do modelo e pode incluir barras e apps.
        if (area.right - area.left > 950 || area.bottom - area.top > 850) return null
        return area
    }
}
