import numpy as np

from saat72.fire.metrics import confusion_metrics, severity


def test_severity_classes():
    d = np.array([-0.2, 0.05, 0.10, 0.2, 0.3, 0.5, 0.66, 0.9])
    assert severity(d).tolist() == [0, 0, 1, 1, 2, 3, 4, 4]


def test_confusion_metrics():
    ref = np.array([1, 1, 1, 0, 0, 0], bool)
    pred = np.array([1, 1, 0, 1, 0, 0], bool)
    m = confusion_metrics(pred, ref)
    assert (m["tp"], m["fp"], m["fn"]) == (2, 1, 1)
    assert m["precision"] == round(2 / 3, 4) and m["recall"] == round(2 / 3, 4)
    assert m["iou"] == 0.5
    assert confusion_metrics(np.zeros(3, bool), np.zeros(3, bool))["f1"] == 0.0


def test_arrival_hours_first_detection():
    import geopandas as gpd
    import pandas as pd
    from shapely.geometry import box

    from saat72.fire.progression import arrival_hours, burnt_by
    grid = gpd.GeoDataFrame({"cell_id": ["a", "b", "c"]},
                            geometry=[box(0, 0, 250, 250), box(250, 0, 500, 250), box(5000, 0, 5250, 250)],
                            crs=32635)
    t0 = pd.Timestamp("2021-07-29T10:00Z")
    hot = gpd.GeoDataFrame({"t": [t0 + pd.Timedelta(hours=h) for h in (2, 5, 1)], "sensor": ["VIIRS"] * 3},
                           geometry=gpd.points_from_xy([100, 100, 375], [100, 100, 100]), crs=32635)
    r = arrival_hours(grid, hot, t0).set_index("cell_id")
    assert r.loc["a", "first_h"] == 1 and r.loc["a", "last_h"] == 5 and r.loc["a", "n_detections"] == 3
    assert r.loc["b", "first_h"] == 1            # 375 m'deki tespit 190 m dairesiyle b'ye değer
    assert np.isnan(r.loc["c", "first_h"]) and r.loc["c", "n_detections"] == 0
    assert burnt_by(r["first_h"].to_numpy(), 1.5).tolist() == [True, True, False]
    assert burnt_by(r["first_h"].to_numpy(), np.inf).tolist() == [True, True, False]


def _cfg():
    return {"timeline": {"front_window_h": 12}, "threat": {"scale_m": 1000},
            "exposure": {"population": 0.5, "buildings": 0.5}, "weights": {"exposure": 1.0, "threat": 1.0},
            "uncertainty": {"stale_h": 12}}


def test_snapshot_uses_only_past_and_zeroes_burnt():
    import pandas as pd

    from saat72.fire.priority import snapshot
    cells = pd.DataFrame({"x": [0, 500, 3000, 0], "y": [0, 0, 0, 5000], "population": [10, 10, 10, 0],
                          "buildings": [5, 5, 5, 8], "first_h": [1.0, np.nan, np.nan, np.nan]})
    hot_xy = np.array([[0, 0], [3000, 0]])
    hot_h = np.array([1.0, 20.0])                   # ikinci tespit gelecekte (t=10'da görülmemeli)
    s = snapshot(cells, hot_xy, hot_h, 10.0, _cfg())
    assert s.burnt.tolist() == [True, False, False, False]
    assert s.priority.iloc[0] == 0                  # yanmış hücre listeden çıkar
    assert s.priority.iloc[1] > s.priority.iloc[2]  # cepheye yakın hücre önde; gelecekteki tespit etkisiz
    assert s.priority.iloc[3] > 0                   # nüfus yok ama bina var: maruziyet sıfır değil
    assert s.uncertainty.iloc[0] == 9 / 12          # son gözlem t=1, karar anı t=10


def test_auc():
    from saat72.fire.priority import auc
    assert auc(np.array([0.9, 0.8, 0.1, 0.2]), np.array([1, 1, 0, 0])) == 1.0
    assert auc(np.array([0.5, 0.5]), np.array([1, 0])) == 0.5
    assert np.isnan(auc(np.array([1.0, 2.0]), np.array([1, 1])))


def test_aircraft_cycle_and_allocation():
    from saat72.fire.aircraft import AircraftType, allocate, litres_per_hour
    a = AircraftType("s", capacity_l=6000, cruise_speed_mps=100, refill_min=2, drop_min=1, water="any")
    # 6 km su mesafesi: 2*6000/100 = 120 s uçuş + 180 s = 300 s → 12 tur/saat
    assert litres_per_hour(a, np.array([6000.0]))[0] == 72000
    # iki araç, iki hedef: değerli hedef önce; doyum yüzünden ikinci araç diğer hedefe gider
    value = np.array([1.0, 0.8])
    lph = np.array([[50000.0, 50000.0], [50000.0, 50000.0]])
    choice, load = allocate(value, lph, saturation=10000)
    assert sorted(choice.tolist()) == [0, 1] and load.tolist() == [50000.0, 50000.0]
    # değeri sıfır hedefe araç gönderilmez
    choice, _ = allocate(np.array([0.0]), np.array([[1000.0]]), 10000)
    assert choice.tolist() == [-1]


def test_burnmodel_sliding_window():
    # kayan pencere: çıktı girişle aynı boyutta, ağırlıklar pozitif, sabit model → sabit olasılık
    import torch

    from saat72.fire.burnmodel import predict, window_weights

    w = window_weights(64)
    assert w.shape == (64, 64) and w.min() > 0 and w.max() == 1.0

    class Const(torch.nn.Module):
        def forward(self, x):
            return torch.zeros(x.shape[0], 1, *x.shape[2:])

    x = np.random.default_rng(0).normal(size=(12, 100, 150)).astype(np.float32)
    p = predict(Const(), x, size=64, stride=48, device="cpu")
    assert p.shape == (100, 150)
    assert np.allclose(p, 0.5)


def test_spread_ellipse_and_fuel():
    # eliptik varış süresi: rüzgâr yönünde baş hızı, tersinde (1−e)/(1+e), yanlarda (1−e) oranında
    from saat72.fire.spread import arrival_time, eccentricity

    f = np.ones((121, 121), np.float32)
    t = arrival_time(f, 50.0, [(60, 60)], r_head=1000.0, lb=2.0, wind_to_deg=90.0)   # doğuya esen rüzgâr
    e = eccentricity(2.0)
    assert np.isclose(t[60, 100], 2.0, rtol=1e-6)                       # 2 km doğu, 1 km/sa
    assert np.isclose(t[60, 20], 2.0 * (1 + e) / (1 - e), rtol=1e-6)   # batı (rüzgâra karşı)
    assert np.isclose(t[20, 60], 2.0 / (1 - e), rtol=1e-6)             # kuzey (yan)
    # yanmaz şerit yangını durdurur; yarı yakıt hızı yarıya indirir
    f[:, 80] = 0
    t2 = arrival_time(f, 50.0, [(60, 60)], 1000.0, 1.0, 0.0)
    assert np.isinf(t2[60, 100]) and np.isinf(t2[0, 120])
    g = np.full((41, 41), 0.5, np.float32)
    assert np.isclose(arrival_time(g, 50.0, [(20, 20)], 1000.0, 1.0, 0.0)[20, 40], 2.0, rtol=1e-6)


def _hourly(wind_to, wind_kmh=None, coef=0.0, dem=None, r=100.0, n=41):
    from saat72.fire.spread import arrival_time_hourly
    src = np.zeros((n, n), bool)
    src[n // 2, n // 2] = True
    return arrival_time_hourly(np.ones((n, n)), 50.0, src, r, np.asarray(wind_to, float),
                               None if wind_kmh is None else np.asarray(wind_kmh, float), coef, dem)


def test_hourly_spread_matches_constant_model():
    from saat72.fire.spread import arrival_time
    ref = arrival_time(np.ones((41, 41)), 50.0, [(20, 20)], 100.0, 1.5, 90.0)
    got = _hourly([90.0] * 6)
    m = np.isfinite(got)
    assert m.sum() > 50 and np.allclose(got[m], ref[m], atol=0.02)
    assert (ref[~m] > 6 - 1e-6).all()          # ufka kadar varılan hiçbir hücre atlanmaz


def test_hourly_spread_follows_wind_change_and_speed():
    # 3 saat doğuya, 3 saat kuzeye esen rüzgâr: yangın iki yöne de uzar, batıya ve güneye az
    a = _hourly([90.0] * 3 + [0.0] * 3, [20.0] * 6, 0.5)
    c = 20
    east, west = np.isfinite(a[c, c:]).sum(), np.isfinite(a[c, :c]).sum()
    north, south = np.isfinite(a[:c, c]).sum(), np.isfinite(a[c:, c]).sum()
    assert east > west and north > south
    assert _hourly([90.0] * 6, [30.0] * 6, 0.5)[c, c + 5] < _hourly([90.0] * 6, [5.0] * 6, 0.5)[c, c + 5]


def test_hourly_spread_is_faster_uphill():
    dem = np.tile(np.arange(41) * 15.0, (41, 1))   # doğuya doğru yükselen yamaç (~17°)
    a = _hourly([0.0] * 6, dem=dem)
    assert a[20, 23] < a[20, 17]


def test_wind_lb_grows_and_is_bounded():
    from saat72.fire.spread import wind_lb
    assert wind_lb(0) == 1.0 and wind_lb(10) < wind_lb(30) <= 4.0 and wind_lb(200) == 4.0
