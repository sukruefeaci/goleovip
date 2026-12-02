export default function HowItWorks() {
  return (
    <div className="prose">
      <h2>Nasıl çalışır?</h2>
      <p>
        goleo VIP, iddaa oranlarını yurt dışındaki en keskin bahis piyasasıyla (Pinnacle) karşılaştırır. Amaç tahmin satmak değil, iddaa&apos;nın
        oranının ya da çizgisinin piyasadan <b>ayrıştığı</b> yerleri göstermek ve sonuçlarını dürüstçe takip etmektir.
      </p>

      <h3>Sekmeler</h3>
      <ul>
        <li>
          <b>🔍 Oran açığı:</b> iddaa oranının yurt dışının marjı atılmış adil oranından yüksek olduğu tercihler. Açık = iddaa oranı × yurt dışı
          ihtimali − 1. Bulunan her açık; açılış, bulunduğu an ve şimdiki oranla kaydedilir, maç bitince sonuçlanır. Kartlarda tercihin tersi ve
          oranı da görünür. <b>📏 Çizgi açığı</b>: iddaa aynı oranı yurt dışından daha kolay bir çizgide veriyor. <b>Açılış çizgi açığı</b>:
          iddaa bir pazarı (ör. korner) yurt dışından farklı ana çizgiden açmış.
        </li>
        <li>
          <b>📉 Düşen oranlar:</b> Pinnacle&apos;da açılıştan bu yana fiyatı belirgin düşen tercihler (bilgili para ya da haber işareti) ve
          iddaa&apos;nın bu düşüşü takip edip etmediği. Alt ligler ve pazar türüne (sonuç, gol, korner, kart) göre süzülebilir.
        </li>
        <li>
          <b>📊 Oran analizi:</b> geçmişte aynı oranlarla oynanmış binlerce maçta en çok tutan tercih.
        </li>
        <li>
          <b>🔄 Dönüş:</b> her gün İY/MS 1/2 · 2/1 olma ihtimali en yüksek 5 maç ve 1/X · 2/X olma ihtimali en yüksek 5 maç. <b>Oranı
          düşenler</b>: iddaa&apos;da 1/2 ve 2/1 oranı düşen maçlar.
        </li>
        <li>
          <b>🎟️ Kupon:</b> yüksek olasılıklı tercihlerden kupon.
        </li>
        <li>
          <b>🧠 Yapay zeka (üst çubuk):</b> sistemlerin ne öğrendiği, ne kadar dürüst olduğu ve kendini geliştirme önerileri.
        </li>
      </ul>

      <h3>Veriler</h3>
      <ul>
        <li>
          <b>Pinnacle</b> (OddsPapi üzerinden): maç sonucu, gol, ilk yarı, takım golleri, korner ve kart oranları; açılış oranları dahil.
        </li>
        <li>
          <b>iddaa:</b> tüm bülten ve maç detayındaki korner / kart çizgileri. iddaa oranları Nesine, Misli, Bilyoner, Oley ve tüm iddaa
          sitelerinde aynıdır.
        </li>
        <li>
          <b>Football-Data ve ClubElo:</b> büyük liglerde Avrupa piyasası oranları ve takım güç puanları.
        </li>
        <li>
          <b>FotMob:</b> maç sonuçları ve istatistikler (korner, kart, ilk yarı skoru).
        </li>
      </ul>

      <h3>Hesap</h3>
      <p>
        Yurt dışı oranlarından marj atılarak adil olasılık bulunur. Yurt dışında birebir aynı seçenek varsa doğrudan kullanılır (
        <b>doğrudan</b>); yoksa yurt dışının diğer çizgilerinden gol, korner ve kart dağılımı kurulup hesaplanır (<b>türetilmiş</b>).
        Türetilmiş değerler doğrudan olanlardan daha az kesindir.
      </p>
      <p className="muted">
        Önemli: açık, tek maçta değil uzun vadede avantaj demektir; açık bulunan tercih de kaybedebilir. Site bilgi amaçlıdır, kazanç garantisi
        vermez. 18 yaş altı kullanamaz.
      </p>
    </div>
  );
}
