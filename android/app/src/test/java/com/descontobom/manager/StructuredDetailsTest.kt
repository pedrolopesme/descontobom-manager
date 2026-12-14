package com.descontobom.manager
import org.junit.Assert.*
import org.junit.Test
class StructuredDetailsTest {
 private val p = Product(id="1", name="TV 43 polegadas", fullPrice=100.0, discountedPrice=90.0, picture="", url="", originalUrl="", description="Tela Full HD", rating=0.0, ratingCount=0, storeDomain="", coupon="Cupom PRIMEIRA10 para primeira compra")
 @Test fun groundedData() {
  val json = """{"response":{"technical_specs":[{"label":"Resolução","value":"Full HD"},{"label":"Painel","value":"OLED"}],"selling_points":[{"title":"Tela Full HD","description":"Resolução Full HD"}],"usage_steps":[{"text":"Cupom PRIMEIRA10 para primeira compra","coupon_code":"PRIMEIRA10"},{"text":"Cupom PRIMEIRA10 para primeira compra","coupon_code":"INVENTADO"}]}}"""
  val r = Editor.parseStructured(json, p)!!
  assertEquals(listOf(TechnicalSpec("Resolução", "Full HD")), r.technicalSpecs)
  assertEquals(1, r.sellingPoints.size)
  assertEquals(listOf(UsageStep("Cupom PRIMEIRA10 para primeira compra", "PRIMEIRA10")), r.usageSteps)
 }
 @Test fun malformedResponsePreservesData() { assertNull(Editor.parseStructured("""{"response":{"technical_specs":[]}}""", p)); assertNull(Editor.parseStructured(null,p)) }
 @Test fun noConditionsWithoutEvidence() { val json="""{"response":{"technical_specs":[],"selling_points":[],"usage_steps":[{"text":"Primeira compra","coupon_code":"PRIMEIRA10"}]}}"""; assertTrue(Editor.parseStructured(json,p.copy(coupon=""))!!.usageSteps.isEmpty()) }
 @Test fun longValuesAndTitleAreRejected() {
  val longValue = "A".repeat(101)
  val json = """{"response":{"technical_specs":[{"label":"Título","value":"TV 43 polegadas"},{"label":"Tela","value":"$longValue"}],"selling_points":[],"usage_steps":[]}}"""
  assertTrue(Editor.parseStructured(json,p.copy(description=longValue))!!.technicalSpecs.isEmpty())
 }
}
