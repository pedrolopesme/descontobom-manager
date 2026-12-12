package com.descontobom.manager

import kotlinx.coroutines.channels.Channel

/**
 * Fila que alterna entre as chaves (lojas): cada retirada pega o próximo item de uma loja diferente da anterior,
 * então 50 ofertas da Amazon seguidas de 30 do Mercado Livre saem intercaladas (Amazon, ML, Amazon, ML...).
 * Dentro de cada loja a ordem de chegada é mantida. Aceita vários consumidores.
 */
class FairQueue<T> {
    private val lock = Any()
    private val byKey = LinkedHashMap<String, ArrayDeque<T>>()
    private val tokens = Channel<Unit>(Channel.UNLIMITED)   // um por item: quem recebe um token tem item garantido

    fun send(key: String, item: T) {
        synchronized(lock) { byKey.getOrPut(key) { ArrayDeque() }.addLast(item) }
        tokens.trySend(Unit)
    }

    /** Sem mais itens e fila fechada: null. */
    suspend fun receive(): T? {
        if (tokens.receiveCatching().isFailure) return null
        return synchronized(lock) {
            val key = byKey.keys.first()
            val queue = byKey.remove(key)!!
            val item = queue.removeFirst()
            if (queue.isNotEmpty()) byKey[key] = queue    // volta para o fim da rodada
            item
        }
    }

    fun close() { tokens.close() }

    val size: Int get() = synchronized(lock) { byKey.values.sumOf { it.size } }
}
