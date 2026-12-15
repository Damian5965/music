CXX = g++
CXXFLAGS = -O3 -march=native -mtune=native -fopenmp -std=c++17 -funroll-loops -fno-math-errno -Wall -Wextra -Wno-unused-parameter
SRC = src/main.cpp
OUT = forest_render

all: $(OUT)

$(OUT): $(SRC) src/common.hpp src/scene.hpp src/trace.hpp src/shade.hpp
	$(CXX) $(CXXFLAGS) -o $(OUT) $(SRC)

clean:
	rm -f $(OUT)

.PHONY: all clean
