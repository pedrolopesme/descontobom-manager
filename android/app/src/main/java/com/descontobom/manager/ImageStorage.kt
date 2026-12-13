package com.descontobom.manager

import android.util.Base64
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.util.UUID

/**
 * Copia a imagem da loja para o Firebase Storage do DescontoBom (o mesmo bucket usado pelo
 * publisher em Go: promotions/<id>/<arquivo>) e devolve a URL pública com token.
 * Fala com a API JSON do Cloud Storage usando um token OAuth gerado da chave de serviço.
 */
class ImageStorage(serviceAccountJson: String, private val bucket: String) {
    private val key = Json.parseToJsonElement(serviceAccountJson).jsonObject
    private val clientEmail = key["client_email"]!!.jsonPrimitive.content
    private val privateKey = key["private_key"]!!.jsonPrimitive.content
    private val tokenUri = key["token_uri"]?.jsonPrimitive?.content ?: "https://oauth2.googleapis.com/token"

    private var token: String? = null
    private var tokenExpiresAt = 0L

    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

    private fun signedJwt(now: Long): String {
        val header = b64("""{"alg":"RS256","typ":"JWT"}""".toByteArray())
        val claims = b64(
            """{"iss":"$clientEmail","scope":"https://www.googleapis.com/auth/devstorage.read_write","aud":"$tokenUri","iat":$now,"exp":${now + 3600}}""".toByteArray()
        )
        val pem = privateKey.replace("-----BEGIN PRIVATE KEY-----", "").replace("-----END PRIVATE KEY-----", "").replace(Regex("\\s"), "")
        val rsa = KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(Base64.decode(pem, Base64.DEFAULT)))
        val sig = Signature.getInstance("SHA256withRSA").apply { initSign(rsa); update("$header.$claims".toByteArray()) }.sign()
        return "$header.$claims.${b64(sig)}"
    }

    private suspend fun accessToken(): String = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis() / 1000
        token?.takeIf { now < tokenExpiresAt - 60 }?.let { return@withContext it }
        val body = FormBody.Builder()
            .add("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer")
            .add("assertion", signedJwt(now)).build()
        Http.client.newCall(Request.Builder().url(tokenUri).post(body).build()).execute().use { r ->
            val text = r.body?.string().orEmpty()
            if (!r.isSuccessful) error("token Google HTTP ${r.code}: ${text.take(160)}")
            val o = Json.parseToJsonElement(text).jsonObject
            token = o["access_token"]!!.jsonPrimitive.content
            tokenExpiresAt = now + (o["expires_in"]?.jsonPrimitive?.content?.toLongOrNull() ?: 3600)
            PipelineState.log("  token do Firebase obtido")
            token!!
        }
    }

    data class Variants(val thumb: String, val cover: String)

    /** Gera arquivos independentes por publicação para não invalidar imagens já armazenadas em cache. */
    suspend fun mirror(productId: String, imageUrl: String): Variants {
        val (bytes, type) = download(imageUrl)
        val suffix = UUID.randomUUID().toString()
        val variants = try { withContext(Dispatchers.Default) { makeVariants(bytes) } }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) {
            val extension = when (type.lowercase()) {
                "image/jpeg", "image/jpg" -> "jpg"
                "image/png" -> "png"
                "image/webp" -> "webp"
                "image/avif" -> "avif"
                "image/gif" -> "gif"
                else -> throw e
            }
            PipelineState.log("  imagem: formato não convertido; usando original ($type)")
            val original = upload("promotions/$productId/$suffix-original.$extension", bytes, type)
            return Variants(original, original)
        }
        val cover = upload("promotions/$productId/$suffix-cover.webp", variants.second)
        val thumb = upload("promotions/$productId/$suffix-thumb.webp", variants.first)
        return Variants(thumb, cover)
    }

    private fun makeVariants(bytes: ByteArray): Pair<ByteArray, ByteArray> {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { "imagem em formato não suportado" }
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 1000) sample *= 2
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: error("não foi possível decodificar a imagem")
        try {
            fun encode(max: Int, quality: Int): ByteArray {
                val factor = minOf(1.0, max.toDouble() / maxOf(bitmap.width, bitmap.height))
                val scaled = if (factor < 1.0) Bitmap.createScaledBitmap(bitmap, maxOf(1, (bitmap.width * factor).toInt()), maxOf(1, (bitmap.height * factor).toInt()), true) else bitmap
                try {
                    val out = ByteArrayOutputStream()
                    @Suppress("DEPRECATION")
                    val format = if (Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
                    check(scaled.compress(format, quality, out)) { "não foi possível converter a imagem" }
                    return out.toByteArray()
                } finally { if (scaled !== bitmap) scaled.recycle() }
            }
            return encode(400, 78) to encode(1000, 85)
        } finally { bitmap.recycle() }
    }

    private suspend fun upload(objectPath: String, bytes: ByteArray, type: String = "image/webp"): String {
        val dl = UUID.randomUUID().toString()
        val meta = """{"name":"$objectPath","contentType":"$type","metadata":{"firebaseStorageDownloadTokens":"$dl"}}"""
        val multipart = MultipartBody.Builder().setType("multipart/related".toMediaType())
            .addPart(meta.toRequestBody("application/json; charset=UTF-8".toMediaType()))
            .addPart(bytes.toRequestBody(type.toMediaType())).build()
        val auth = accessToken()
        withContext(Dispatchers.IO) {
            val req = Request.Builder().url("https://storage.googleapis.com/upload/storage/v1/b/$bucket/o?uploadType=multipart")
                .header("Authorization", "Bearer $auth").post(multipart).build()
            Http.client.newCall(req).execute().use { r ->
                val text = r.body?.string().orEmpty()
                PipelineState.log("  upload Firebase $objectPath [${r.code}, ${bytes.size}B]")
                if (!r.isSuccessful) error("upload HTTP ${r.code}: ${text.take(200)}")
            }
        }
        return "https://firebasestorage.googleapis.com/v0/b/$bucket/o/${URLEncoder.encode(objectPath, "UTF-8")}?alt=media&token=$dl"
    }

    private suspend fun download(url: String): Pair<ByteArray, String> {
        if (url.startsWith("file://")) {                       // recorte local do Vision Crawler
            val f = java.io.File(url.removePrefix("file://"))
            return withContext(Dispatchers.IO) { f.readBytes() } to "image/jpeg"
        }
        for (candidate in listOf(biggerAmazon(url), url).distinct()) {
            val r = Http.getImageBytes(candidate)
            if (r != null) return r.bytes to r.type.substringBefore(';')
            PipelineState.log("  imagem $candidate: nenhuma variante de download funcionou")
        }
        error("não consegui baixar a imagem $url")
    }

    /** m.media-amazon.com serve miniaturas por padrão (..._AC_UF350,350_QL50_); pede uma versão maior. */
    private fun biggerAmazon(url: String) =
        if (url.contains("media-amazon.com/images/I/")) url.replace(Regex("\\._[^/]*_\\.(jpg|png|webp)$"), "._SL800_.$1") else url
}
