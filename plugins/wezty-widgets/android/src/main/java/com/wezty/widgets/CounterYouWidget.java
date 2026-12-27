package com.wezty.widgets;
public class CounterYouWidget extends CounterWidgetBase {
    long startMs(WeztySnapshot s) { return s.num("counterYouStartMs", 1782216840000L); }
    String title() { return "من يوم ما قولتيلي بحبك 💗"; }
    int requestCode() { return 4941; }
}
